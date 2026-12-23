// Plan search off the main thread: large trade budgets take up to a second.
import { dreamPlans } from "../../lib/dream";

self.onmessage = ({ data: { id, inputs } }) => self.postMessage({ id, result: dreamPlans(inputs) });
