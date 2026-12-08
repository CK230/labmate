import torch
from token_ids import BOS, EOS, PAD

def decoder_batch(sentences):
    targets = [[BOS, *sentence, EOS] for sentence in sentences]
    width = max(map(len, targets))
    full = torch.tensor([target + [PAD] * (width-len(target)) for target in targets])
    decoder_input = full[:, :-1]
    labels = full[:, :-1]
    return decoder_input, labels
