import numpy as np

def responsibilities(component_densities, mixture_weights):
    weighted = np.asarray(component_densities) * np.asarray(mixture_weights)
    totals = weighted.sum(axis=1, keepdims=True)
    return weighted / totals
