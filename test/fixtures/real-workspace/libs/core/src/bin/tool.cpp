#include "core/core.hpp"

#include <cstdlib>
#include <iostream>

int main() {
    const char* data = std::getenv("SHOP_DATA");
    std::cout << core::greeting() << " SHOP_DATA=" << (data ? data : "(unset)") << '\n';
    return 0;
}
