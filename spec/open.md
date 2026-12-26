# Opening and keyboard

| Spark   | Labels    |
| ------- | --------- |
| Alpha   | news      |
| Beta    | web       |
| Gamma   | news, web |
| Delta   |           |
| Epsilon | extra     |

| View  |
| ----- |
| news  |
| web   |
| extra |

## Opening a spark

| Rule | Given                             | Do                                                      | Then                                                         |
| ---- | --------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------ |
| O1   |                                   | click the spark `Alpha`                                 | this tab goes to `alpha`; no new tab                         |
| O2   |                                   | press Enter on the spark `Alpha`                        | this tab goes to `alpha`; no new tab                         |
| O3   |                                   | Ctrl+click the spark `Alpha`                            | new tabs open on `alpha`; FireDial stays                     |
| O4   |                                   | middle click the spark `Alpha`                          | new tabs open on `alpha`; FireDial stays                     |
| O5   |                                   | in the menu of the spark `Alpha` pick `Open in new tab` | new tabs open on `alpha`; FireDial stays                     |
| O6   | Edit is on                        | click the spark `Alpha`                                 | marked are `Alpha`; FireDial stays; no new tab               |
| O62  | Edit is on                        | Ctrl+click the spark `Alpha`                            | marked are `Alpha`; FireDial stays; no new tab               |
| O7   | Edit is on                        | middle click the spark `Alpha`                          | new tabs open on `alpha`; FireDial stays; marked are nothing |
| O8   | Edit is on                        | middle click the view `news`                            | new tabs open on `alpha`, `gamma`; marked are nothing        |
| O9   | the labels are listed; Edit is on | middle click the label `web`                            | new tabs open on `beta`, `gamma`; marked are nothing         |
| O60  | Edit is on                        | press Enter on the spark `Alpha`                        | marked are `Alpha`; FireDial stays; no new tab               |

## Opening several

| Rule | Given                 | Do                                                                                | Then                                         |
| ---- | --------------------- | --------------------------------------------------------------------------------- | -------------------------------------------- |
| O10  |                       | in the menu of the view `news` pick `Open all`                                    | new tabs open on `alpha`, `gamma`            |
| O11  |                       | middle click the view `news`                                                      | new tabs open on `alpha`, `gamma`            |
| O12  | the labels are listed | middle click the label `web`                                                      | new tabs open on `beta`, `gamma`             |
| O13  | Edit is on            | mark the views `news`, `extra`; in the menu of the view `news` pick `Open all`    | new tabs open on `alpha`, `epsilon`, `gamma` |
| O14  | Edit is on            | mark the sparks `Alpha`, `Beta`; in the menu of the spark `Alpha` pick `Open all` | new tabs open on `alpha`, `beta`             |

## Many tabs

| Rule | Given                             | Do                                                             | Then                                |
| ---- | --------------------------------- | -------------------------------------------------------------- | ----------------------------------- |
| O20  | a view of `14` sparks             | in the menu of the view `many` pick `Open all`                 | `14` new tabs open; no dialog       |
| O21  | a view of `15` sparks             | in the menu of the view `many` pick `Open all`                 | it asks `Open 15 tabs?`; no new tab |
| O22  | a view of `15` sparks             | in the menu of the view `many` pick `Open all`; click `Open`   | `15` new tabs open                  |
| O23  | a view of `15` sparks             | in the menu of the view `many` pick `Open all`; click `Cancel` | no dialog; no new tab               |
| O24  | a view of `15` sparks             | middle click the view `many`                                   | it asks `Open 15 tabs?`; no new tab |
| O25  | a view of `15` sparks; Edit is on | press Ctrl+A; in the menu of the spark `S1` pick `Open all`    | it asks `Open 15 tabs?`; no new tab |

## URLs that FireDial can't open

| Rule | Given                                                                                        | Do                                                                                         | Then                                                                                                     |
| ---- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| O30  | `Delta` has the URL `file:///C:/a.txt`                                                       | click the spark `Delta`                                                                    | copied is `file:///C:/a.txt`; FireDial stays; no new tab                                                 |
| O31  | `Delta` has the URL `javascript:void(0)`                                                     | click the spark `Delta`                                                                    | copied is `javascript:void(0)`; FireDial stays; no new tab                                               |
| O32  | `Delta` has the URL `file:///C:/a.txt`                                                       | middle click the spark `Delta`                                                             | copied is `file:///C:/a.txt`; FireDial stays; no new tab                                                 |
| O33  | `Delta` has the URL `file:///C:/a.txt`                                                       | Ctrl+click the spark `Delta`                                                               | copied is `file:///C:/a.txt`; FireDial stays; no new tab                                                 |
| O34  | `Delta` has the URL `file:///C:/a.txt`                                                       | press Enter on the spark `Delta`                                                           | copied is `file:///C:/a.txt`; FireDial stays; no new tab                                                 |
| O35  | `Alpha` has the URL `file:///C:/a.txt`; the clipboard holds `before`                         | in the menu of the view `news` pick `Open all`                                             | new tabs open on `gamma`; the clipboard still holds `before`                                             |
| O36  | `Alpha` has the URL `file:///C:/a.txt`                                                       | in the menu of the view `news` pick `Open all`                                             | the notification says `Opened 1 of 2 tabs`                                                               |
| O37  | `Alpha` and `Beta` have the URL `file:///C:/a.txt`; the clipboard holds `before`; Edit is on | mark the sparks `Alpha`, `Beta`, `Gamma`; in the menu of the spark `Alpha` pick `Open all` | new tabs open on `gamma`; the notification says `Opened 1 of 3 tabs`; the clipboard still holds `before` |
| O38  | `Alpha` and `Gamma` have the URL `file:///C:/a.txt`; the clipboard holds `before`            | in the menu of the view `news` pick `Open all`                                             | the notification says `No tab could be opened`; no new tab; the clipboard still holds `before`           |
| O39  | `Delta` has the URL `file:///C:/a.txt`; Edit is on                                           | middle click the spark `Delta`                                                             | copied is `file:///C:/a.txt`; FireDial stays; no new tab                                                 |

## The web and a URL typed

| Rule | Given | Do                                                            | Then                                                               |
| ---- | ----- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| O40  |       | type in the search `foo`; press Down; take it with Enter      | the default engine searches for `foo`                              |
| O41  |       | type in the search `foo`; click the web suggestion            | the default engine searches for `foo`                              |
| O42  |       | type in the search `@wikipedia foo`; take it with Enter       | `wikipedia` searches for `foo`                                     |
| O43  |       | type the URL of `alpha`; take it with Enter                   | this tab goes to `alpha`                                           |
| O44  |       | type the URL of `alpha`; click Go to                          | this tab goes to `alpha`                                           |
| O45  |       | type in the search `foo`; Ctrl+click the web suggestion       | in a new tab the default engine searches for `foo`; FireDial stays |
| O46  |       | type in the search `foo`; press Down; take it with Ctrl+Enter | in a new tab the default engine searches for `foo`; FireDial stays |
| O58  |       | type in the search `node.js`                                  | offered first are `Go to https://node.js`, `FireDial: node.js`     |
| O59  |       | type in the search `node.js`; take it with Enter              | this tab goes to the URL `https://node.js/`                        |

## Arrow keys

| Rule | Given      | Do                                               | Then                              |
| ---- | ---------- | ------------------------------------------------ | --------------------------------- |
| O50  |            | press `/`; press Down                            | the focus is on the spark `Alpha` |
| O51  |            | type in the search `gam`; press Down; press Down | the focus is on the spark `Gamma` |
| O52  |            | press `/`; press Down; press Right; press Right  | the focus is on the spark `Delta` |
| O53  |            | press `/`; press Down; press Right; press Left   | the focus is on the spark `Alpha` |
| O54  |            | press `/`; press Down; press Up                  | the focus is on the search        |
| O55  |            | press `/`; press Down; press Left                | the focus is on the search        |
| O61  | Edit is on | press `/`; press Down; press Right; press Right  | the focus is on the spark `Delta` |

## The key /

| Rule | Given | Do                     | Then                                            |
| ---- | ----- | ---------------------- | ----------------------------------------------- |
| O56  |       | type in the search `/` | the search says `/`                             |
| O57  |       | press Down; press `/`  | the focus is on the search; the search is empty |
