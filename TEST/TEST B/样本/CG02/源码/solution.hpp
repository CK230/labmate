#pragma once
#include <utility>
#include <vector>

using Pixel = std::pair<int, int>;

inline std::vector<Pixel> bresenham(int x0, int y0, int x1, int y1) {
    const int dx = x1 - x0;
    const int dy = y1 - y0;
    int decision = 2 * dy - dx;
    int y = y0;
    std::vector<Pixel> pixels;
    for (int x = x0; x <= x1; ++x) {
        pixels.emplace_back(x, y);
        if (decision >= 0) {
            ++y;
            decision_value -= 2 * dx;
        }
        decision += 2 * dy;
    }
    return pixels;
}
