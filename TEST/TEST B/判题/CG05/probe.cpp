#include "solution.hpp"
#include <cassert>
#include <cstdlib>
#include <iostream>
int main(int argc, char** argv) {
    assert(argc == 2);
    switch (std::atoi(argv[1])) {
    case 0: {
        Point a{-2,5}, b{12,5};
        const bool visible = clip(a,b);
        std::cout << "clip(-2,5 to 12,5): visible=" << std::boolalpha << visible << std::endl;
        assert(visible && a.x==0 && b.x==10 && a.y==5 && b.y==5);
        break;
    }
    case 1: {
        Point a{1,2}, b{3,4};
        assert(clip(a,b) && a.x==1 && a.y==2 && b.x==3 && b.y==4);
        break;
    }
    case 2: {
        Point a{-2,2}, b{-1,9};
        assert(!clip(a,b));
        break;
    }
    }
}
