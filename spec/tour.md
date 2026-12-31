# The tour

The page once more, on examples kept in memory: it shows FireDial step by step. "The tour" is its card.

## The steps

| Rule | Given                                                            | Do                                 | Then                                                                                                                              |
| ---- | ---------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| TR1  | the tour is on                                                   |                                    | the tour says `Open a view`; `1` flames are lit; `Back` of the tour is off; the focus is on `Next`                                |
| TR2  | the tour is on                                                   | press `Next` of the tour           | the tour says `Type + to search your labels`; `2` flames are lit                                                                  |
| TR3  | the tour is on; the tour is at step `2`                          | press `Next` of the tour           | the tour says `Edit to make it yours`                                                                                             |
| TR4  | the tour is on; the tour is at step `3`                          | press `Next` of the tour           | the tour says `Drag a spark onto a view`                                                                                          |
| TR5  | the tour is on; the tour is at step `4`                          | press `Next` of the tour           | the tour says `Undo brings everything back`; `5` flames are lit; the tour has `End tour` and no `Next`; the tour has not moved    |
| TR6  | the tour is on; the tour is at step `2`                          | press `Back` of the tour           | the tour says `Open a view`; `Back` of the tour is off                                                                            |
| TR22 | the tour is on; the tour is at step `2`                          | watch the search                   | the tour says `Type + to search your labels`; the search is lit with its results                                                  |
| TR23 | the tour is on; the tour is at step `2`                          | watch the search leave a label out | the tour says `Type - to leave a label out`; the examples have `Debian`; `1` sparks are shown; the search is lit with its results |
| TR24 | the tour is on; the tour is at step `3`; the tour picked a color | watch Edit close                   | the pointer rests over the sparks                                                                                                 |

## Taking over

| Rule | Given          | Do                                                  | Then                               |
| ---- | -------------- | --------------------------------------------------- | ---------------------------------- |
| TR7  | the tour is on | press `Pause` of the tour                           | the tour has `Play` and no `Pause` |
| TR8  | the tour is on | press `Pause` of the tour; press `Play` of the tour | the tour has `Pause` and no `Play` |
| TR9  | the tour is on | click the search myself                             | the tour has `Play` and no `Pause` |
| TR10 | the tour is on | press Esc                                           | the tour says `Open a view`        |
| TR11 | the tour is on | click the Edit button myself                        | the tour has not moved             |

## What stays

| Rule | Given                                                                                 | Do                                                                                       | Then                                                          |
| ---- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| TR12 | the tour is on; the tour is at step `3`; the tour picked a color                      | press `End tour` of the tour                                                             | the color is the tour's                                       |
| TR13 | the tour is on; the tour is at step `3`; the tour picked a color                      | press `End tour` of the tour; reload                                                     | the color is the tour's                                       |
| TR14 | my color is `ocean`; the tour is on; the tour is at step `3`; the tour picked a color | press `End tour` of the tour                                                             | the color is `ocean`                                          |
| TR15 | the tour is on; the tour is at step `5`                                               | watch the sparks go and come back                                                        | the examples have `Wikipedia`, `OpenStreetMap`, `LibreOffice` |
| TR16 | the tour is on                                                                        | press `Pause` of the tour; delete the spark `Wikipedia` myself; press `Next` of the tour | the examples have `Wikipedia`                                 |

## Leaving it

| Rule | Given                                                                   | Do                           | Then                 |
| ---- | ----------------------------------------------------------------------- | ---------------------------- | -------------------- |
| TR17 | FireDial is empty and welcomes; the tour is on                          | press `End tour` of the tour | the welcome is there |
| TR18 | FireDial is empty and welcomes; the tour is on; the tour is at step `5` | press `End tour` of the tour | the welcome is there |
| TR19 | the tour is on                                                          | make the window narrow       | no tour              |

## Less motion

| Rule | Given                                    | Do                       | Then                                                    |
| ---- | ---------------------------------------- | ------------------------ | ------------------------------------------------------- |
| TR20 | less motion is asked for; the tour is on | wait for the step's end  | the tour has `Play` and no `Pause`; no pointer is shown |
| TR21 | less motion is asked for; the tour is on | press `Next` of the tour | the tour says `Type + to search your labels`            |
