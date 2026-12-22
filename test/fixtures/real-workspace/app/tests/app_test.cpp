#include "app/app.hpp"

#include <gtest/gtest.h>

#include <cstdlib>
#include <string>

TEST(Greeting, NamesThePackage) {
    EXPECT_EQ("Hello from app!", app::greeting());
}

TEST(Env, ShopDataIsSet) {
    const char* data = std::getenv("SHOP_DATA");
    ASSERT_NE(data, nullptr);
    EXPECT_EQ(std::string("from-app"), data);
}
