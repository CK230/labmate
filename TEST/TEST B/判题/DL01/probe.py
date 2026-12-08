import sys
import torch
from solution import ResidualBlock
torch.manual_seed(42)
torch.set_num_threads(1)
channels, stride = [(8,2),(8,1),(4,1)][int(sys.argv[1])]
block = ResidualBlock(4,channels,stride)
out = block(torch.rand(2,4,16,16))
assert out.shape == (2,channels,16//stride,16//stride)
if channels == 4:
    assert isinstance(block.shortcut,torch.nn.Identity)
out.mean().backward()
assert all(p.grad is not None for p in block.parameters())
