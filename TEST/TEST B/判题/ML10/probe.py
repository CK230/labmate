import sys
import numpy as np
from solution import batches
x = np.arange(9).reshape(-1,1)
y = x[:,0] + 100
rows = list(batches(x,y,4,np.random.default_rng(42)))
i = int(sys.argv[1])
if i == 0:
    assert all(np.array_equal(a[:,0]+100,b) for a,b in rows)
elif i == 1:
    assert [len(a) for a,_ in rows] == [4,4,1]
else:
    assert sorted(np.concatenate([a[:,0] for a,_ in rows])) == list(range(9))
    assert sorted(np.concatenate([b for _,b in rows])) == list(range(100,109))
