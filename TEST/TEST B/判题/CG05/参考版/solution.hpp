#pragma once
#include "outcode.hpp"

inline bool clip(Point& a, Point& b) {
    while (true) {
        const int code_a = outcode(a);
        const int code_b = outcode(b);
        if ((code_a | code_b) == 0) return true;
        if ((code_a & code_b) != 0) return false;
        const int side = code_a != 0 ? code_a : code_b;
        const double dx = b.x - a.x;
        const double dy = b.y - a.y;
        Point hit;
        if (side & TOP) hit = {a.x + dx * (10 - a.y) / dy, 10};
        else if (side & BOTTOM) hit = {a.x + dx * (0 - a.y) / dy, 0};
        else if (side & RIGHT) hit = {10, a.y + dy * (10 - a.x) / dx};
        else hit = {0, a.y + dy * (0 - a.x) / dx};
        (code_a != 0 ? a : b) = hit;
    }
}
