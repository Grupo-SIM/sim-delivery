// Preload of the unit tests: modules resolve the API address while they are imported, and a clean checkout (CI) has
// neither a .env file nor a page origin to take it from.
process.env.VITE_API_URL ||= "http://localhost:3333";
