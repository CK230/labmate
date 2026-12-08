import sys
from solution import gradients
args, wanted = [((2,3,1),(42,14)), ((8,0,4),(0,8)), ((1,-2,3),(-4,2))][int(sys.argv[1])]
assert gradients(*args) == wanted
