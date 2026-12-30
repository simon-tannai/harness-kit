# Native UI tests

- Tests sit beside the code, with the runner the app's guide file names (usually Jest with the `jest-expo` preset and React Native Testing Library).
- Each screen section gets three tests: loading, loaded, and a failed request followed by a retry.
- Forms and mutations get behavior tests, with the HTTP boundary mocked from the spec's API contract.
- Find elements by role and accessible label (`getByRole('button', { name: ... })`), never by test id when a role exists.
- Mock native modules at the boundary (secure store, notifications, camera), never the component under test.
- A test can't prove the layout: the simulator screenshots do.
