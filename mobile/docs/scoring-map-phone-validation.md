# Score and route phone validation — AB#90

Run this checklist on both an iPhone and Android development build using two test accounts.

1. Record a short trip with at least three GPS updates, stop it, and confirm it appears in History.
2. Open the trip and confirm start/end markers follow the travelled direction and the route stays inside the map.
3. Confirm pending scoring shows **Score pending**, then refresh after processing and verify the 0–100 score.
4. In mock mode, confirm the UI says **Demo score — mock**.
5. Disable connectivity and confirm score loading shows the retry state without hiding the saved trip or route.
6. Sign out, sign into the second account, and confirm the first account's trip, route, and score are not visible.
7. Record a trip without usable GPS and confirm **Route unavailable** appears without a crash.

Automated fixtures cover projection bounds, event thresholds, empty recordings, score states, malformed scores, and account/trip ID isolation. Physical validation remains necessary for real GPS accuracy and OS permission behavior.
