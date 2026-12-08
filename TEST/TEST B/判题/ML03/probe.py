import sys
import numpy as np
from solution import responsibilities
i = int(sys.argv[1])
if i == 0:
    result = responsibilities([[1,2],[3,1],[4,2]], [.3,.7])
    assert result.shape == (3,2) and np.allclose(result.sum(axis=1), 1)
elif i == 1:
    assert np.allclose(responsibilities([[1,1]], [.25,.75]), [[.25,.75]])
else:
    assert np.allclose(responsibilities([[3,1],[2,2]], [.5,.5]), [[.75,.25],[.5,.5]])
