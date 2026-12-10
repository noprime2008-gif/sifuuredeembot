# Security Specification & Threat Model

## 1. Data Invariants
1. Only an authenticated, email-verified administrator (`noprime2008@gmail.com` or an entry in `/admins/{uid}`) may read or write any Firestore collection (`users`, `codes`, `tasks`, `vplink_tokens`, `redeem_history`, `config`).
2. All document IDs must strictly match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters long.
3. All string fields enforce explicit `.size()` bounds to prevent resource exhaustion.
4. `completed_tasks` arrays on `/users/{telegramId}` are bounded to `<= 200` elements and validated.
5. `channels` arrays on `/config/{configId}` are bounded to `<= 20` elements.
6. VPLink tokens are single-use (`pending` -> `completed` -> `used`) and require a minimum 15-second dwell time and max 3 completions per IP per UTC day.

## 2. Dirty Dozen Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/users/12345`
2. Unauthenticated write on `/codes/code1`
3. Signed-in non-admin user read on `/codes/code1`
4. Signed-in user with matching admin email but `email_verified: false` reading `/config/main`
5. Signed-in user creating `/admins/self` to escalate privilege
6. Admin writing `/codes/code1` with extra ghost field `isHacked: true`
7. Admin writing `/codes/code1` with invalid status `"stolen"`
8. Admin writing `/tasks/task1` with negative `points: -5`
9. Admin writing `/tasks/task1` with 2KB `title` string (> 140 chars)
10. Admin writing `/users/12345` with >200 items in `completed_tasks`
11. Signed-in non-admin user listing `/redeem_history`
12. Unauthenticated delete on `/tasks/task1`
