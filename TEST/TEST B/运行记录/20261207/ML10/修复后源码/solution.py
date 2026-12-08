def batches(x, y, batch_size, rng):
    order = rng.permutation(len(x))
    x_shuffled, y_shuffled = x[order], y[order]
    for start in range(0, len(x), batch_size):
        end = start + batch_size
        yield x_shuffled[start:end], y_shuffled[start:end]
