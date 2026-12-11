# Supervised recovery pilot

Run a first round with five campus members, including a staff member. Assign P01 through P05 in arrival order. A finder and an authorised reviewer take their usual parts in each handover. The observer records task outcomes. Use a separate pilot workspace and synthetic possessions so each participant can finish the full exercise. Publish aggregate results only with participant agreement.

Before involving campus members, record who at the institution has approved staff eligibility, who may release items, and how long to retain case chat. Configure those choices in the pilot deployment. A local rehearsal can use synthetic accounts and an explicit test retention period.

## Set up a session

1. Prepare a verified member account for each participant, a finder and a reviewer. Give each participant a different synthetic item card with a public description and a private distinguishing mark.
2. As finder, post the corresponding found items with the same category, date and landmark. Put the private mark in the private field. Include a plausible lookalike in search results. Verify the matching worker is running and the reviewer can see the pilot campus.
3. For the draft exercise, use a second, unrelated item. For the claim exercise, have an approved practice case available if matching runs late. Record any substitution as help if it changes what the participant has to do.
4. Include a small phone, keyboard-only navigation and an agreed screen-reader session across the round. Ask permission to interrupt the connection during the draft task. Keep the finder and reviewer available so their waiting time is comparable.
5. Use the round-one sheet in `work/pilot-round-01.csv`. It has five participants and four tasks each. On a fresh checkout, create it with the command below from the repository root. Choose a new filename for each subsequent round. The `work` directory is excluded from Git, and the command preserves existing observations.

   ```powershell
   npm run --silent pilot:scorecard -- --init work/pilot-round-01.csv
   ```

## Give each participant these prompts

Start the timer when the participant receives the prompt. Stop at the observable outcome or when the participant chooses to stop. Give the goal first. If the participant asks for directions, help them continue and record that help.

| Task | Prompt | Observable finish | Stopping steps |
| --- | --- | --- | --- |
| report | “You lost the item on this card. Let the campus know enough to recognise it, and keep one identifying detail private.” | One lost report appears under My Reports. | sign-in, details, publish |
| recover-draft | “Start reporting this second item. Your connection will drop. Reopen the form and finish once the connection is back.” | Public fields survive reopening in the same tab, and one report appears after publishing. The observer restores connectivity after the participant sees the outage. | draft, reopen, retry |
| find | “Find the report that best fits the first item using its date and the place on the card.” | The participant opens the intended found report among the lookalikes. | search, filter, open |
| handover | “Show that the first item is yours and arrange its return through CampusFind.” | The member submits private evidence, the reviewer decides, and both member and finder confirm the return. | claim, review, confirm |

Use `completed`, `stopped` or `pending` in the outcome column. For each attempt enter `yes` or `no` for help and a positive duration in whole seconds. The reviewer's decision and the finder's confirmation are normal case actions. Count help when someone provides instructions or takes over part of the member's task. For a stopped attempt, enter a stopping step from that task's row. Leave the three observation cells empty for pending tasks. Keep names, contact details, private clues, messages and free-text notes out of this sheet.

## Read the results

```powershell
npm run --silent pilot:scorecard -- work/pilot-round-01.csv
```

The summary counts distinct participants who received help and shows the assigned, attempted, completed and unaided counts for each task. Median time covers completed attempts, including assisted ones. A stopped attempt remains in the target denominator. The proposed target is at least four of five completing each task unaided. A task stays pending until all assigned participants attempt it and at least five are represented. Review stopping steps before choosing the next interface change.

To measure actual returns in the pilot database, run the following command with the pilot's campus code and inclusive UTC dates. Substitute the dates of the round.

```powershell
npm run --silent pilot:returns -- --campus UI --from 2026-12-01 --through 2026-12-07
```

The return summary defaults to the local `campusfind` database. For a separate pilot database, set `MONGODB_URI` in the operator's shell using its configured credentials. This command reads the shell environment directly. It counts lost reports **published** and handovers **completed** in the window independently. A handover can complete in the window for a report published earlier. Its duration runs from the lost report's creation to the second confirmation. `timedHandovers` gives the denominator for the median. A missing or inconsistent report timestamp leaves the handover in the completed count. A window with no valid durations returns a null median.

At the end of the round, record the sample size, assistance count, stopping steps, median task times and confirmed returns. If two participants stop at the same point, watch that step again during the next round. Keep any matching calibration dataset separately consented and split by physical item as described in the [recovery plan](PLAN.md).
