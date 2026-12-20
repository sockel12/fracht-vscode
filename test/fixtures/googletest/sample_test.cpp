#include <gtest/gtest.h>

#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <string>
#include <unistd.h>

static std::string greeting() {
    return "Hello";
}

TEST(Greeting, SaysHello) {
    EXPECT_EQ("Hello", greeting());
}

TEST(Greeting, IsShort) {
    std::cout << "greeting is " << greeting() << std::endl;
    EXPECT_EQ(std::string("Hi"), greeting());
}

TEST(Arithmetic, Adds) {
    int sum = 2 + 2;
    std::cerr << "adding" << std::endl;
    EXPECT_TRUE(sum == 5);
    ASSERT_EQ(5, sum) << "two and two";
}

TEST(Arithmetic, Multiplies) {
    EXPECT_TRUE(2 * 3 == 6);
}

class Counter : public ::testing::Test {
protected:
    Counter() : count(0) {}
    int count;
};

TEST_F(Counter, StartsAtZero) {
    EXPECT_EQ(0, count);
}

class Parity : public ::testing::TestWithParam<int> {};

TEST_P(Parity, IsEven) {
    EXPECT_EQ(0, GetParam() % 2);
}

#ifdef INSTANTIATE_TEST_SUITE_P
INSTANTIATE_TEST_SUITE_P(Small, Parity, ::testing::Values(2, 3, 4));
#else
INSTANTIATE_TEST_CASE_P(Small, Parity, ::testing::Values(2, 3, 4));
#endif

template <typename T>
class Sizes : public ::testing::Test {};

typedef ::testing::Types<char, int, long> SizeTypes;
#ifdef TYPED_TEST_SUITE
TYPED_TEST_SUITE(Sizes, SizeTypes);
#else
TYPED_TEST_CASE(Sizes, SizeTypes);
#endif

TYPED_TEST(Sizes, AtLeastOne) {
    EXPECT_GE(sizeof(TypeParam), 1u);
}

template <typename T>
class Shapes : public ::testing::Test {};

#ifdef TYPED_TEST_SUITE_P
TYPED_TEST_SUITE_P(Shapes);
#else
TYPED_TEST_CASE_P(Shapes);
#endif

TYPED_TEST_P(Shapes, IsDefaultConstructible) {
    TypeParam value = TypeParam();
    (void)value;
    SUCCEED();
}

#ifdef REGISTER_TYPED_TEST_SUITE_P
REGISTER_TYPED_TEST_SUITE_P(Shapes, IsDefaultConstructible);
INSTANTIATE_TYPED_TEST_SUITE_P(Numbers, Shapes, SizeTypes);
#else
REGISTER_TYPED_TEST_CASE_P(Shapes, IsDefaultConstructible);
INSTANTIATE_TYPED_TEST_CASE_P(Numbers, Shapes, SizeTypes);
#endif

#ifdef GTEST_SKIP
TEST(Later, IsSkipped) {
    GTEST_SKIP() << "not yet";
}
#endif

// Slow while SAMPLE_SLOW_SECONDS is set or the file slow.txt exists, for that many seconds.
TEST(Slow, TakesItsTime) {
    const char* seconds = std::getenv("SAMPLE_SLOW_SECONDS");
    std::FILE* file = std::fopen("slow.txt", "r");
    int wait = seconds == 0 ? 0 : std::atoi(seconds);
    if (file != 0) {
        if (std::fscanf(file, "%d", &wait) != 1) {
            wait = 60;
        }
        std::fclose(file);
    }
    sleep(static_cast<unsigned>(wait));
    SUCCEED();
}

// Aborts while SAMPLE_CRASH is set or the file crash.txt exists.
TEST(Crash, Aborts) {
    std::FILE* file = std::fopen("crash.txt", "r");
    if (file != 0) {
        std::fclose(file);
    }
    if (std::getenv("SAMPLE_CRASH") != 0 || file != 0) {
        std::cout << "about to crash" << std::endl;
        std::abort();
    }
}

TEST(Greeting, DISABLED_Later) {
    FAIL();
}
