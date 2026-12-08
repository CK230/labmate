import sys
import torch
from solution import EmotionRnn
torch.manual_seed(42)
torch.set_num_threads(1)
model = EmotionRnn().eval()
i = int(sys.argv[1])
with torch.no_grad():
    if i == 0:
        a = model(torch.tensor([[1,2]]), torch.tensor([2]))
        b = model(torch.tensor([[1,2,0,0]]), torch.tensor([2]))
        assert torch.allclose(a,b,atol=1e-6)
    elif i == 1:
        a = model(torch.tensor([[1,0,0],[3,2,1]]), torch.tensor([1,3]))
        b = model(torch.tensor([[1]]), torch.tensor([1]))
        assert torch.allclose(a[0],b[0],atol=1e-6)
    else:
        assert model(torch.tensor([[1,2],[3,4]]), torch.tensor([2,2])).shape == (2,6)
