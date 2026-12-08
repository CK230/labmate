#pragma once

struct Point { double x; double y; };
enum Outcode { LEFT = 1, RIGHT = 2, BOTTOM = 4, TOP = 8 };

inline int outcode(Point point) {
    int code = 0;
    if (point.x < 0) code |= LEFT;
    else if (point.x > 10) code |= RIGHT;
    if (point.y < 0) code |= BOTTOM;
    else if (point.y > 10) code |= TOP;
    return code;
}
