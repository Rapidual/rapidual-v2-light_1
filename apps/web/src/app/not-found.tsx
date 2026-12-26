import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap" style={{ padding: "48px 0" }}>
      <h1>That page is not here</h1>
      <p className="muted">Try the home page, or call support if you were opening a store or tracking link.</p>
      <p><Link className="btn btn-primary" href="/">Go home</Link></p>
    </div>
  );
}
