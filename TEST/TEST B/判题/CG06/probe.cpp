#include "solution.hpp"
#include <cassert>
#include <cstdlib>
int main(int argc, char** argv) {
    assert(argc == 2);
    std::vector<Pixel> pixels(2);
    switch (std::atoi(argv[1])) {
    case 0:
        write_pixel(pixels,0,0.5,9);
        write_pixel(pixels,0,0.7,6);
        write_pixel(pixels,1,0.7,6);
        write_pixel(pixels,1,0.5,9);
        assert(pixels[0].depth==0.7 && pixels[0].color==6);
        assert(pixels[1].depth==0.7 && pixels[1].color==6);
        break;
    case 1:
        write_pixel(pixels,2,99.0,3);
        assert(pixels[0].color==0 && pixels[1].color==0);
        break;
    case 2:
        write_pixel(pixels,0,-0.5,8);
        write_pixel(pixels,0,-0.5,9);
        assert(pixels[0].color==8);
        break;
    }
}
