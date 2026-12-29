/** Mistakes in a map someone wants to bring in. */
export function ProblemList({ problems, action }: { problems: string[]; action: string }) {
  return (
    <div className="problems" role="alert">
      <strong>
        {problems.length === 1 ? "1 problem" : `${problems.length} problems`} to fix before {action}. You can paste this list back to your AI.
      </strong>
      <ul>
        {problems.map((problem, index) => (
          <li key={index}>{problem}</li>
        ))}
      </ul>
    </div>
  );
}
