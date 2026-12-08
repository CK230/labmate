#pragma once
#include <cstddef>
#include <limits>
#include <vector>

struct Pixel {
    double depth = -std::numeric_limits<double>::infinity();
    int color = 0;
};

inline void write_pixel(std::vector<Pixel>& pixels, std::size_t index, double depth, int color) {
    if (index >= pixels.size()) return;
    if (depth < pixels[index].depth) pixels[index] = {depth, color};
}
