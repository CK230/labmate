import numpy as np

def design(x):
    return x

def fit(features, targets):
    x = design(features)
    if np.linalg.matrix_rank(x) != x.shape[1]:
        raise ValueError("rank")
    return np.linalg.inv(x.T @ x) @ x.T @ targets
