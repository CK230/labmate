def batches(x, y, batch_size, rng):
    x_order = rng.permutation(len(x))
    y_order = rng.permutation(len(y))
    for start in range(0, len(x), batch_size):
        end = start + batch_size
        yield x[x_order[start:end]], y[y_order[start:end]]
