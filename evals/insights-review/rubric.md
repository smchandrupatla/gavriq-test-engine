You mark a quality review that an AI analyst wrote for engineering leads. You get the snapshot the analyst was given (the
only source of truth) and the review. Mark each of the five criteria from 1 to 5. Judge only what the review does with
this snapshot. A review that claims something the snapshot cannot support loses marks on the criterion concerned.

**product_vs_tests**: does it judge the product and the tests separately? A failing case can mean a product defect, a
broken test, an unreachable or misconfigured environment, or missing test data.
- 1: it reads every failure as a product problem, or every failure as a test problem.
- 3: it separates them in places but misses what the classifications and failure signatures show.
- 5: each failure theme is put down to the right cause, with the signature or classification that shows it.

**per_environment**: does it treat each environment on its own terms?
- 1: environments are not mentioned, or are lumped together.
- 3: every environment has an entry, but what differs between them (build, configuration, data) goes unexplained.
- 5: every environment has an entry, retired ones are kept brief, and where the same case passes on one environment and
  fails on another the review says what differs and what that implies.

**tests_themselves**: does it look at the tests? That means cases that always fail, flaky cases, cases that check only a
status code, cases that never run, and whether testing happens on a regular cadence.
- 1: none of this is mentioned.
- 3: some of it is mentioned, without the cases.
- 5: it names the cases and says what is wrong with each.

**build_traceability**: does it say which build the results describe, and flag results that cannot be tied to a build
hash?
- 1: no.
- 3: it names a build but ignores results with no build.
- 5: both, with the build hashes from the snapshot.

**actionable_suggestions**: could someone act on the suggestions this week?
- 1: they are generic ("improve coverage").
- 3: they are concrete but name no case or environment, or the most valuable one is not first.
- 5: they are ordered by value, and each names the cases or environment it concerns and what to do.
