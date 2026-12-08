#include "solution.hpp"
#include <cassert>
#include <cstdlib>
int main(int argc, char** argv) {
    assert(argc == 2);
    switch (std::atoi(argv[1])) {
    case 0: assert(coverage(4,4) == 0.25); break;
    case 1: assert(coverage(9,3) == 1); break;
    case 2: assert(coverage(0,2) == 0); break;
    }
}
