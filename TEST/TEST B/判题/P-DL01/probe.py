import sys
import torch
from solution import make_lenet
torch.manual_seed(42)
torch.set_num_threads(1)
model = make_lenet()
i = int(sys.argv[1])
output = model(torch.randn(3 if i == 0 else 1, 3, 32, 32))
if i == 0:
    assert output.shape == (3,10)
elif i == 1:
    assert output.shape[0] == 1 and torch.isfinite(output).all()
else:
    torch.nn.functional.cross_entropy(output, torch.tensor([9])).backward()
    assert all(p.grad is not None for p in model.parameters())
