import sys
import numpy as np
from solution import classify
i = int(sys.argv[1])
if i == 0:
    assert classify(np.array([[[20]], [[200]]]), ["a","b"], np.array([[21]])) == "a"
elif i == 1:
    assert classify(np.array([[[250]]]), ["a"], np.array([[0]])) == "a"
else:
    images = np.array([[[[3,7,12]]], [[[200,12,3]]]], dtype=np.uint8)
    assert classify(images, ["a","b"], images[1]) == "b"
