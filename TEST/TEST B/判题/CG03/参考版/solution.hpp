#pragma once
#include <algorithm>
#include <cmath>
#include <utility>
#include <vector>

using Point = std::pair<int, int>;

inline std::vector<int> scanline_pixels(const std::vector<Point>& polygon, int y) {
    std::vector<double> hits;
    for (std::size_t i = 0; i < polygon.size(); ++i) {
        auto a = polygon[i];
        auto b = polygon[(i + 1) % polygon.size()];
        if (a.second > b.second) std::swap(a, b);
        if (a.second == b.second || y < a.second || y >= b.second) continue;
        const double fraction = static_cast<double>(y - a.second) / (b.second - a.second);
        hits.push_back(a.first + fraction * (b.first - a.first));
    }
    std::sort(hits.begin(), hits.end());
    std::vector<int> pixels;
    for (std::size_t i = 0; i + 1 < hits.size(); i += 2) {
        for (int x = static_cast<int>(std::ceil(hits[i])); x < hits[i + 1]; ++x) pixels.push_back(x);
    }
    return pixels;
}
