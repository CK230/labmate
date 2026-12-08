#pragma once

inline double coverage(int hits, int side) {
    return static_cast<double>(hits) / (side * side);
}
