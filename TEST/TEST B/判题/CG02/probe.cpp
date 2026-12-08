#include "solution.hpp"
#include <cassert>
#include <cstdlib>
int main(int argc, char** argv) {
    assert(argc == 2);
    switch (std::atoi(argv[1])) {
    case 0: assert((bresenham(0,0,4,2)==std::vector<Pixel>{{0,0},{1,1},{2,1},{3,2},{4,2}})); break;
    case 1: assert((bresenham(-1,3,1,3)==std::vector<Pixel>{{-1,3},{0,3},{1,3}})); break;
    case 2: assert((bresenham(2,2,4,4)==std::vector<Pixel>{{2,2},{3,3},{4,4}})); break;
    }
}
