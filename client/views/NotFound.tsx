import { Link } from "wouter";

export function NotFound() {
  return (
    <div class="empty">
      <h1>That page isn't here</h1>
      <p>The stop or line may have changed.</p>
      <Link class="button" href="/">See nearby departures</Link>
    </div>
  );
}
