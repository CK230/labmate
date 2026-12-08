import torch
from torch import nn

class EmotionRnn(nn.Module):
    def __init__(self):
        super().__init__()
        self.embedding = nn.Embedding(16, 4, padding_idx=0)
        self.rnn = nn.GRU(4, 5, batch_first=True)
        self.classifier = nn.Linear(5, 6)

    def forward(self, tokens, lengths):
        states, _ = self.rnn(self.embedding(tokens))
        rows = torch.arange(tokens.shape[0], device=tokens.device)
        last = states[rows, lengths - 1]
        return self.classifier(last)
