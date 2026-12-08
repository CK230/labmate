import sys
import numpy as np
from solution import design, fit
i = int(sys.argv[1])
if i == 0:
    x = np.array([[0,0],[1,0],[0,1],[2,3]])
    assert np.allclose(fit(x, 30 + x @ [2,-4]), [30,2,-4])
elif i == 1:
    assert np.array_equal(design(np.array([[3],[5]])), [[1,3],[1,5]])
else:
    try:
        fit(np.zeros((3, 2)), np.arange(3))
    except ValueError as error:
        assert str(error) == "rank"
    else:
        raise AssertionError("singular design accepted")
