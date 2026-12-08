import numpy as np

def classify(train_images, train_labels, query):
    features = train_images.astype(float).reshape(len(train_images), -1)
    query_features = query.astype(float).reshape(-1)
    distances = np.sum((features - query_features) ** 2, axis=1)
    return train_labels[np.argmin(distances)]
