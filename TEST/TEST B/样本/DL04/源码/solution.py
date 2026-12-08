import torch
from torch import nn

class EmotionTransformer(nn.Module):
    def __init__(self):
        super().__init__()
        self.embedding = nn.Embedding(16, 8)
        self.position = nn.Embedding(16, 8)
        self.encoder = nn.TransformerEncoderLayer(8, 2, 16, dropout=0, batch_first=True)
        self.head = nn.Linear(8, 6)

    def forward(self, tokens):
        positions = torch.arange(tokens.shape[1], device=tokens.device)
        values = self.embedding(tokens) + self.position(positions)
        return self.head(self.encoder(values).mean(dim=1))

def classification_loss(model, tokens, labels):
    return nn.functional.cross_entropy(model(tokens), labels.float())
