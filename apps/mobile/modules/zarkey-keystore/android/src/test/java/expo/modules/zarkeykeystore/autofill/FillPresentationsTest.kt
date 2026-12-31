package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Test

class FillPresentationsTest {
  @Test
  fun matchesLeaveRoomForTheOtherSuggestions() {
    assertEquals(4, FillPresentations.matchPlaces(5, generate = false, code = false))
    assertEquals(3, FillPresentations.matchPlaces(5, generate = true, code = false))
    assertEquals(3, FillPresentations.matchPlaces(5, generate = false, code = true))
    assertEquals(2, FillPresentations.matchPlaces(5, generate = true, code = true))
  }

  @Test
  fun aSmallStripHasNoMatchesAndNeverLessThanNone() {
    // The one place left is for "Search Zarkey".
    assertEquals(0, FillPresentations.matchPlaces(1, generate = false, code = false))
    assertEquals(0, FillPresentations.matchPlaces(1, generate = true, code = true))
    assertEquals(0, FillPresentations.matchPlaces(2, generate = false, code = true))
    assertEquals(0, FillPresentations.matchPlaces(0, generate = true, code = true))
  }
}
