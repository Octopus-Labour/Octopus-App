import { AddStaffForm } from "./AddStaffForm";

export default function NewStaffPage() {
  return (
    <div className="flex flex-col gap-6 max-w-md">
      <h1 className="text-lg font-semibold">Add staff</h1>
      <AddStaffForm />
    </div>
  );
}
