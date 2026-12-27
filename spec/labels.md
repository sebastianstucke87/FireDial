# Labels

| Spark | Labels    |
| ----- | --------- |
| Alpha | news      |
| Beta  | web       |
| Gamma | news, web |
| Delta |           |
| Echo  |           |

| View |
| ---- |
| news |
| Mine |
| Mine |

| Label |
| ----- |
| idea  |

## The list of labels

| Rule | Given                                | Do                                                                                                       | Then                                                                               |
| ---- | ------------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| L1   |                                      | list the labels                                                                                          | the list is `idea`, `Mine`, `news`, `web`                                          |
| L2   | the labels are listed                | list the views                                                                                           | the list is `news`, `Mine`, `Mine`                                                 |
| L75  | the labels are listed; `web` is open | list the views                                                                                           | the list is `news`, `Mine`, `Mine`; it shows `Beta`, `Gamma`                       |
| L67  | the labels are listed                | open `web`                                                                                               | `web` is open; it shows `Beta`, `Gamma`                                            |
| L3   | the labels are listed                | add the label `Zoo`; reload                                                                              | the list is `idea`, `Mine`, `news`, `web`, `Zoo`                                   |
| L66  | the labels are listed                | click the + of the sidebar                                                                               | the new row asks for `Add label`                                                   |
| L4   | the labels are listed                | add the label `Zoo`; undo                                                                                | the list is `idea`, `Mine`, `news`, `web`                                          |
| L68  | the labels are listed                | add the label `Zoo`; undo; redo                                                                          | the list is `idea`, `Mine`, `news`, `web`, `Zoo`                                   |
| L5   | the labels are listed                | add the label `WEB`                                                                                      | the list is `idea`, `Mine`, `news`, `web`                                          |
| L6   | the labels are listed                | add the label `c++`; add the label `-`; add the label `+web`; add the label `red, blue`                  | listed are also `c++`, `-`, `+web`, `red, blue`                                    |
| L7   | the labels are listed                | add the label `'; DROP TABLE sparks; --`; add the label `<img src=x>`; add the label `__proto__`; reload | listed are also `'; DROP TABLE sparks; --`, `<img src=x>`, `__proto__`             |
| L8   | the labels are listed; Edit is on    | open `web`; mark the sparks `Beta`, `Gamma`; click `Remove from web`                                     | the list is `idea`, `Mine`, `news`, `web`; it shows nothing                        |
| L9   | the labels are listed; Edit is on    | open `web`; mark the sparks `Beta`, `Gamma`; click `Delete`                                              | the list is `idea`, `Mine`, `news`, `web`; the sparks are `Alpha`, `Delta`, `Echo` |
| L10  | Edit is on                           | list the views; in the menu of the view `news` pick `Delete`; click `Delete view`; list the labels       | the list is `idea`, `Mine`, `news`, `web`; `Alpha` has the labels `news`           |

## Rename, merge, delete

| Rule | Given                             | Do                                                           | Then                                                                                                              |
| ---- | --------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| L11  | the labels are listed; Edit is on | rename `news` to `press`; list the views                     | the list is `press`, `Mine`, `Mine`; `Alpha` has the labels `press`                                               |
| L12  | the labels are listed; Edit is on | rename `Mine` to `Yours`; list the views                     | the list is `news`, `Yours`, `Yours`                                                                              |
| L13  | the labels are listed; Edit is on | rename `news` to `web`                                       | the list is `idea`, `Mine`, `web`; `Alpha` has the labels `web`                                                   |
| L14  | the labels are listed; Edit is on | rename `news` to `web`; undo                                 | the list is `idea`, `Mine`, `news`, `web`; `Gamma` has the labels `news`, `web`                                   |
| L15  | the labels are listed; Edit is on | drag the label `web` onto `idea`                             | the list is `web`, `idea`, `Mine`, `news`; `Beta` has the labels `web`; the labels are sorted `Custom`; no dialog |
| L16  | the labels are listed; Edit is on | mark the labels `web`, `news`; click `Merge`; list the views | the list is `news`, `Mine`, `Mine`                                                                                |
| L17  | the labels are listed; Edit is on | mark the labels `web`, `news`; click `Merge`                 | the list is `idea`, `Mine`, `web`; `Alpha` has the labels `web`                                                   |
| L18  | the labels are listed; Edit is on | mark the labels `web`, `news`; click `Merge`; undo           | the list is `idea`, `Mine`, `news`, `web`; `Alpha` has the labels `news`                                          |
| L69  | the labels are listed; Edit is on | mark the labels `web`, `news`; click `Merge`; undo; redo     | the list is `idea`, `Mine`, `web`; `Alpha` has the labels `web`                                                   |
| L19  | the labels are listed; Edit is on | drag the label `news` onto Delete                            | the list is `idea`, `Mine`, `web`; `Alpha` has the labels nothing; no dialog                                      |
| L20  | the labels are listed; Edit is on | drag the label `news` onto Delete; list the views            | the list is `news`, `Mine`, `Mine`                                                                                |
| L21  | the labels are listed; Edit is on | drag the label `news` onto Delete; undo                      | the list is `idea`, `Mine`, `news`, `web`; `Alpha` has the labels `news`                                          |
| L70  | the labels are listed             | in the menu of the label `news` pick `Delete`                | the list is `idea`, `Mine`, `web`; `Alpha` has the labels nothing; no dialog                                      |

## Dropping

| Rule | Given                             | Do                                                                                            | Then                                                                                                   |
| ---- | --------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| L22  | the labels are listed; Edit is on | drag the spark `Delta` onto `web`                                                             | `Delta` has the labels `web`                                                                           |
| L23  | the labels are listed; Edit is on | mark the sparks `Alpha`, `Delta`; drag the spark `Delta` onto `idea`                          | `Delta` has the labels `idea`; `Alpha` has the labels `idea`, `news`                                   |
| L24  | the labels are listed; Edit is on | drag the spark `Delta` onto the +; type `Fresh`; press Enter                                  | `Delta` has the labels `Fresh`; `All` is open                                                          |
| L71  | Edit is on                        | drag the spark `Delta` onto the +; type `Fresh`; press Enter                                  | the list is `news`, `Mine`, `Mine`, `Fresh`; `Delta` has the labels `Fresh`                            |
| L72  | Edit is on                        | list the views; mark the spark `Delta`; click the + of the sidebar; type `Fresh`; press Enter | the list is `news`, `Mine`, `Mine`, `Fresh`; `Delta` has the labels `Fresh`; marked are nothing        |
| L73  | the labels are listed; Edit is on | mark the spark `Delta`; click the + of the sidebar; type `Fresh`; press Enter                 | the list is `Fresh`, `idea`, `Mine`, `news`, `web`; `Delta` has the labels `Fresh`; marked are nothing |
| L25  | the labels are listed; Edit is on | drag the label `web` over Views onto `Mine`; list the views; open `Mine`                      | it shows `Beta`, `Gamma`; `Beta` has the labels `web`                                                  |
| L26  | the labels are listed; Edit is on | drag the label `web` over Views onto `news`; list the views; open `news`                      | it shows `Alpha`, `Beta`, `Gamma`                                                                      |
| L27  | the labels are listed; Edit is on | drag the label `web` over Views onto the +                                                    | the list is `news`, `Mine`, `Mine`, `web`                                                              |
| L76  | the labels are listed; Edit is on | mark the spark `Beta`; mark the label `web`; drag the label `web` over Views onto the +       | there are 3 views; the list is `idea`, `Mine`, `news`, `web`                                           |
| L28  | the labels are listed; Edit is on | mark the labels `news`, `web`; click `Add view`                                               | there are 4 views; it shows `Alpha`, `Beta`, `Gamma`                                                   |
| L29  | Edit is on                        | list the views; open `news`; mark the spark `Alpha`; click `Remove from news`                 | `Alpha` has the labels nothing; it shows `Gamma`                                                       |
| L62  | the labels are listed; Edit is on | mark the labels `web`, `news`; click `Add view`                                               | the list is `news`, `Mine`, `Mine`, `web news`; `web news` is open                                     |
| L74  | the labels are listed; Edit is on | mark the spark `Delta`; mark the label `web`                                                  | `Add view` is off                                                                                      |

## Edit labels

| Rule | Given      | Do                                                                                        | Then                                                         |
| ---- | ---------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| L30  | Edit is on | mark the sparks `Alpha`, `Gamma`; click `Edit labels`                                     | the chips are `news`, `web 1 of 2`; there is no - to pick    |
| L31  | Edit is on | mark the sparks `Alpha`, `Gamma`; click `Edit labels`; click the chip `web`; click `Save` | `Alpha` has the labels `news`, `web`                         |
| L32  | Edit is on | mark the sparks `Alpha`, `Gamma`; click `Edit labels`; take off `news`; click `Save`      | `Alpha` has the labels nothing; `Gamma` has the labels `web` |
| L33  | Edit is on | mark the spark `Delta`; click `Edit labels`; enter `WEB`; click `Save`                    | `Delta` has the labels `web`                                 |
| L34  | Edit is on | mark the spark `Delta`; click `Edit labels`; enter `we`                                   | the chips are `we`                                           |
| L35  | Edit is on | mark the spark `Delta`; click `Edit labels`; enter `zoo`; click `Save`                    | `Delta` has the labels `zoo`                                 |
| L36  | Edit is on | mark the spark `Alpha`; click `Edit labels`; enter `NEWS`                                 | the chips are `news`                                         |
| L37  | Edit is on | mark the spark `Delta`; click `Edit labels`; enter `c++`; click `Save`                    | `Delta` has the labels `c++`                                 |

Enter takes exactly what's typed, here and in **Edit spark**. A longer label is taken with the arrow keys or completed with Tab or the Right arrow, as in the search ([search.md](search.md)); a sign is a character like any other.

| Rule | Given      | Do                                                                                            | Then                                     |
| ---- | ---------- | --------------------------------------------------------------------------------------------- | ---------------------------------------- |
| L54  | Edit is on | mark the spark `Delta`; click `Edit labels`; type in the field `ne`; press Tab; press Enter   | the chips are `news`                     |
| L55  | Edit is on | mark the spark `Delta`; click `Edit labels`; type in the field `ne`; press Right; press Enter | the chips are `news`                     |
| L56  | Edit is on | mark the spark `Delta`; click `Edit labels`; type in the field `ne`; press Down; press Enter  | the chips are `news`                     |
| L57  | Edit is on | mark the spark `Delta`; click `Edit labels`; type in the field `zoo`; press Tab               | the field says `zoo`; the focus moved on |
| L58  | Edit is on | mark the spark `Delta`; click `Edit labels`; type in the field `ne`; click `Save`             | `Delta` has the labels `ne`              |
| L59  | Edit is on | mark the spark `Delta`; click `Edit labels`; type in the field `+ne`; press Tab               | the field says `+ne`; the focus moved on |
| L60  | Edit is on | click the pencil of `Delta`; enter `ne`                                                       | the chips are `ne`                       |
| L61  | Edit is on | click the pencil of `Delta`; type in the field `ne`; press Tab; press Enter                   | the chips are `news`                     |

## Label all

| Rule | Given               | Do                                                                             | Then                                                         |
| ---- | ------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| L38  | `Unlabeled` is open | click `Label all`; enter `web`; click `Next`; enter `news`; click `Done`       | `Delta` has the labels `web`; `Echo` has the labels `news`   |
| L39  | `Unlabeled` is open | click `Label all`; enter `web`; click `Next`; enter `news`; click `Done`; undo | `Delta` has the labels `web`; `Echo` has the labels nothing  |
| L40  | `Unlabeled` is open | click `Label all`; enter `web`; click `Next`; click `Previous`                 | the chips are `web`                                          |
| L41  | `Unlabeled` is open | click `Label all`; click `Next`; enter `news`; click `Done`                    | `Delta` has the labels nothing; `Echo` has the labels `news` |

## Any text is a name

| Rule | Given                             | Do                                                                           | Then                                                                                                  |
| ---- | --------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| L42  | Edit is on                        | mark the spark `Delta`; click `Edit labels`; enter `red, blue`               | the chips are `red, blue`                                                                             |
| L43  | Edit is on                        | mark the spark `Delta`; click `Edit labels`; enter `red, blue`; click `Save` | `Delta` has the labels `red, blue`                                                                    |
| L44  | Edit is on                        | mark the spark `Delta`; click `Edit labels`; enter `+web`; click `Save`      | `Delta` has the labels `+web`                                                                         |
| L45  | `Unlabeled` is open               | click `Label all`; enter `red, blue`; click `Next`; click `Done`             | `Delta` has the labels `red, blue`                                                                    |
| L46  | the labels are listed; Edit is on | rename `news` to `red, blue`; list the views                                 | the list is `red, blue`, `Mine`, `Mine`; `Alpha` has the labels `red, blue`                           |
| L63  | Edit is on                        | mark the spark `Delta`; click `Edit labels`; enter `web, news`               | the chips are `web, news`                                                                             |
| L64  | the labels are listed; Edit is on | empty the name of the label `news`                                           | the list is `idea`, `Mine`, `news`, `web`                                                             |
| L65  | the labels are listed; Edit is on | rename `news` to a name of 401 characters                                    | the notification says `Names can't be over 400 characters`; the list is `idea`, `Mine`, `news`, `web` |

## The order of the labels

| Rule | Given                                                               | Do                                                             | Then                                                                          |
| ---- | ------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| L47  | the labels are listed                                               |                                                                | the labels are sorted `Name`                                                  |
| L48  | the labels are listed; Edit is on; add the label `Abc`              | sort the labels by `Date added`                                | the list is `Abc`, `Mine`, `web`, `news`, `idea`                              |
| L49  | the labels are listed; Edit is on; add the label `Abc`              | sort the labels by `Custom`                                    | the list is `idea`, `news`, `web`, `Mine`, `Abc`                              |
| L50  | the labels are listed; Edit is on; drag the label `web` onto `idea` | add the label `Abc`                                            | the list is `web`, `idea`, `Mine`, `news`, `Abc`                              |
| L51  | the labels are listed; Edit is on; drag the label `web` onto `idea` | sort the labels by `Name`; sort the labels by `Custom`; reload | the list is `web`, `idea`, `Mine`, `news`                                     |
| L52  | the labels are listed; Edit is on                                   | drag the label `web` onto `idea`; undo                         | the list is `idea`, `Mine`, `news`, `web`; the labels are sorted `Name`       |
| L53  | the labels are listed; Edit is on; drag the label `web` onto `idea` | list the views                                                 | the list is `news`, `Mine`, `Mine`; the views are sorted `Custom`             |
| L77  | Edit is on                                                          | sort the labels by `Date added`; list the labels               | the list is `Mine`, `web`, `news`, `idea`; the labels are sorted `Date added` |
