import sys
from solution import decoder_batch
i = int(sys.argv[1])
if i == 0:
    a,b = decoder_batch([[5,6]])
    assert a.tolist() == [[1,5,6]] and b.tolist() == [[5,6,2]]
elif i == 1:
    a,b = decoder_batch([[7],[5,6,7]])
    assert a.tolist() == [[1,7,2,0],[1,5,6,7]]
    assert b.tolist() == [[7,2,0,0],[5,6,7,2]]
else:
    a,b = decoder_batch([[]])
    assert a.tolist() == [[1]] and b.tolist() == [[2]]
