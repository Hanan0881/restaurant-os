I've got the migration. I can review its PostgreSQL design and identify problems, but I cannot provide the independent specialist's formal production approval.

## **Preliminary review**

Not approved for production

The migration has a reasonable starting data model, but several important issues remain:

| Area                   | Finding                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| Tenant separation      | Composite foreign keys help prevent cross-restaurant relationships.                            |
| RLS                    | No RLS policies are included.                                                                  |
| Attendance permissions | Nothing here prevents staff from inserting or modifying their own attendance.                  |
| `recorded_by`          | No foreign key or verification that the recorder belongs to the same restaurant.               |
| Staff deletion         | Deleting staff cascades into scheduled shifts, but attendance is protected by RESTRICT.        |
| Shift scheduling       | No protection against overlapping shifts.                                                      |
| Attendance timestamps  | Present/Late records can currently exist without check-in timestamps.                          |
| Duplicate constraint   | The new staff unique constraint needs checking against the existing schema before application. |

### **What needs specialist review**

1. RLS policies and database grants for all three tables.
2. Owner/Admin-only attendance management.
3. Prevention of staff self-attendance.
4. Strict restaurant-level data isolation.
5. Staff deletion and attendance retention behavior.
6. Audit attribution and protection against forged `recorded_by` values.
7. Concurrent attendance updates and duplicate prevention.

## **My recommendation**

Keep this migration unapplied. Do not connect it to production yet.

You can give a PostgreSQL/Supabase specialist this review request:

Please independently review the migration:

`supabase/migrations/20261220140000_staff_attendance_shifts.sql`

It creates:

- `shift_templates`
- `staff_shifts`
- `staff_attendance`

Intended management roles are Restaurant Owner/Admin. Staff must not mark or modify their own attendance. Each restaurant must have strictly isolated attendance and shift records.

Please inspect the migration alongside our existing multi-tenant schema, authentication functions, RLS policies and grants.

I need a written review explicitly addressing:

1. Whether the migration is safe to apply.
2. Whether Owner/Admin permissions are correctly enforced.
3. Whether staff self-attendance is prevented.
4. Whether cross-restaurant access is prevented.
5. Whether production access and data isolation are adequately protected.
6. Any required SQL corrections.

Please explicitly state whether you approve or reject production application and explain the evidence supporting that decision.

**Current status:** Migration remains unapplied; attendance UI remains draft-only.