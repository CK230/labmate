import torch

def gradients(w_value, x_value, b_value):
    w = torch.tensor(float(w_value), requires_grad=True)
    b = torch.tensor(float(b_value), requires_grad=True)
    loss = (w * x_value + b).square()
    loss.detach().backward()
    return w.grad.item(), b.grad.item()
