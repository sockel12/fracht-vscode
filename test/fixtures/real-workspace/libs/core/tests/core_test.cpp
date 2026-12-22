#include "core/core.hpp"

#include <gtest/gtest.h>

#include <cstdlib>
#include <string>

TEST(Greeting, NamesThePackage) {
    EXPECT_EQ("Hello from core!", core::greeting());
}

TEST(Env, ShopDataIsSet) {
    const char* data = std::getenv("SHOP_DATA");
    ASSERT_NE(data, nullptr);
    EXPECT_EQ(std::string("from-core"), data);
}
