#include "app/app.hpp"
#include "core/core.hpp"

#include <cstdlib>
#include <fstream>
#include <iostream>

int main() {
    const char* data = std::getenv("SHOP_DATA");
    const char* only = std::getenv("CORE_ONLY");
    int answer = 42;
    std::ofstream("shop-env.txt") << app::greeting() << " | " << core::greeting()
                                  << " | SHOP_DATA=" << (data ? data : "(unset)")
                                  << " CORE_ONLY=" << (only ? only : "(unset)") << std::endl;
    std::cout << "SHOP_DATA=" << (data ? data : "(unset)") << std::endl;
    return answer == 42 ? 0 : 1;
}
