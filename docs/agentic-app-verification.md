

\## Production release gate



Before any production deployment:



1\. Re-run the business oracle comparison on staging.

2\. Re-run the browser verification on staging.

3\. Update `VERIFICATION.md` for the specific commit being released.

4\. Record the version ID and release date in the verification record.



Do not proceed with production deployment while any blocking finding or required verification remains unresolved.



If the implementation or release must depart from the approved plan:



\- Explain the reason for the deviation.

\- Obtain approval of the revised plan before proceeding.

\- Re-run the affected verification checks after each fix.

\- Update the release evidence to reflect the final results.



A production release is permitted only when the required checks have passed and the evidence package accurately reflects the commit being released.