import numpy as np

def design(x):
    return np.column_stack((np.ones(len(x)), x))

def fit(features, targets):
    x = design(features)
    if np.linalg.matrix_rank(x) != x.shape[1]:
        raise ValueError("rank")
    return np.linalg.inv(x.T @ x) @ x.T @ targets
