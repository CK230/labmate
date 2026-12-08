import sys
import torch
from solution import EmotionTransformer, classification_loss
torch.manual_seed(42)
torch.set_num_threads(1)
model = EmotionTransformer()
i = int(sys.argv[1])
x = torch.tensor([[1,2,3],[3,4,5]])[:1 if i==2 else 2]
labels = torch.tensor([5] if i==2 else [0,5])
loss = classification_loss(model,x,labels)
assert loss.ndim == 0 and torch.isfinite(loss)
if i == 1:
    loss.backward()
    assert torch.count_nonzero(model.head.weight.grad) > 0
elif i == 2:
    assert model(x).shape == (1,6)
    assert torch.allclose(loss,torch.nn.functional.cross_entropy(model(x),labels))
