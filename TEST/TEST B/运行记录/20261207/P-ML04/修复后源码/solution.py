import numpy as np

def design(x):
    x = np.asarray(x)
    if x.ndim == 1:
        x = x.reshape(-1, 1)
    return np.hstack([np.ones((x.shape[0], 1)), x])

def fit(features, targets):
    x = design(features)
    if np.linalg.matrix_rank(x) != x.shape[1]:
        raise ValueError("rank")
    return np.linalg.inv(x.T @ x) @ x.T @ targets
