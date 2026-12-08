#include "solution.hpp"
#include <cassert>
#include <cstdlib>
int main(int argc, char** argv) {
    assert(argc == 2);
    const std::vector<Point> rectangle{{1,1},{4,1},{4,3},{1,3}};
    const std::vector<Point> concave{{0,0},{5,0},{5,4},{4,4},{4,1},{1,1},{1,4},{0,4}};
    switch (std::atoi(argv[1])) {
    case 0: assert(scanline_pixels(rectangle,3).empty()); break;
    case 1: assert((scanline_pixels(rectangle,1)==std::vector<int>{1,2,3})); break;
    case 2: assert((scanline_pixels(concave,2)==std::vector<int>{0,4})); break;
    }
}
