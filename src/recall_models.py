"""이전 학습 기록으로 오답 확률과 복습 순위를 계산한다."""
import numpy as np
from scipy.optimize import least_squares
from scipy.special import expit
from sklearn.linear_model import LogisticRegression

# gap_s는 단어를 다시 보기까지 지난 초이다. 앱에서 한 문제를 푼 시간과 다르다.
INPUTS = ["gap_s", "right", "wrong"]
FEATURES = ["log1p(gap_s/60)", "log1p(right)", "log1p(wrong)", "right/(right+wrong)"]
DAY = 86400


def features(history):
    gap, right, wrong = history[INPUTS].to_numpy(dtype=float).T
    accuracy = right / (right + wrong)
    # 큰 값의 영향을 줄이기 위해 경과 시간(분)과 누적 횟수에 log(1+x)를 적용한다.
    return np.column_stack([np.log1p(gap / 60), np.log1p(right), np.log1p(wrong), accuracy])


def curve_probability(gap, matrix, theta):
    # 반감기 h는 일 단위. h일이 지나면 정답 확률이 절반이 된다고 가정한다.
    h = np.exp2(np.clip(matrix @ theta, -10, 15))
    return 1 - np.exp2(-gap / DAY / h)


def fit_models(history, target):
    x = features(history)
    classifier = LogisticRegression(max_iter=1000)
    classifier.fit(x, target)
    if classifier.n_iter_.max() >= classifier.max_iter:
        raise RuntimeError("로지스틱 회귀가 수렴하지 않았습니다.")

    gap = history["gap_s"].to_numpy(dtype=float)
    matrix = np.column_stack([np.ones(len(x)), x[:, 1], x[:, 2]])

    # 정답이 많으면 반감기가 늘고 오답이 많으면 줄도록 계수의 부호를 제한한다.
    def residual(theta):
        return curve_probability(gap, matrix, theta) - target

    curve = least_squares(residual, x0=[3., 1., -1.],
                          bounds=([-10., 0., -10.], [15., 10., 0.]))
    if not curve.success:
        raise RuntimeError(f"망각곡선 추정에 실패했습니다. {curve.message}")

    return {
        "intercept": float(classifier.intercept_[0]),
        "weights": classifier.coef_[0].tolist(),
        "curve": curve.x.tolist(),
    }


def predict(history, model):
    """입력은 과거 이력 세 열뿐이다. 이번 정오답(miss)은 제공받지 않는다."""
    x = features(history)
    gap, right, wrong = history[INPUTS].to_numpy(dtype=float).T
    matrix = np.column_stack([np.ones(len(x)), x[:, 1], x[:, 2]])
    return {
        "time": gap,
        "history": wrong / (right + wrong),
        "logit": expit(x @ np.asarray(model["weights"]) + model["intercept"]),
        "curve": curve_probability(gap, matrix, np.asarray(model["curve"])),
    }
