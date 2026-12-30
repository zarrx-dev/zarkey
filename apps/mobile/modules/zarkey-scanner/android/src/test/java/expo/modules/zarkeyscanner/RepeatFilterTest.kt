package expo.modules.zarkeyscanner

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RepeatFilterTest {
  private val filter = RepeatFilter(1000)

  @Test
  fun theFirstReadGoesThrough() {
    assertTrue(filter.accept("one", 0))
  }

  @Test
  fun theSameTextWaitsForTheInterval() {
    assertTrue(filter.accept("one", 0))
    assertFalse(filter.accept("one", 33))
    assertFalse(filter.accept("one", 999))
    assertTrue(filter.accept("one", 1000))
    assertFalse(filter.accept("one", 1001))
  }

  @Test
  fun aNewTextGoesThroughAtOnce() {
    assertTrue(filter.accept("one", 0))
    assertTrue(filter.accept("two", 1))
  }

  @Test
  fun twoCodesInViewDoNotResetEachOther() {
    assertTrue(filter.accept("one", 0))
    assertTrue(filter.accept("two", 0))
    assertFalse(filter.accept("one", 33))
    assertFalse(filter.accept("two", 33))
  }
}
