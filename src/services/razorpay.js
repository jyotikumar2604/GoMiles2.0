// Loads Razorpay's checkout script only when a customer actually pays. The PUBLIC key id comes from our server with each order.
let loading = null;
export function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (!loading) loading = new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true;
    s.onload = () => resolve(window.Razorpay); s.onerror = () => { loading = null; reject(new Error('Could not load the payment window.')); };
    document.head.appendChild(s);
  });
  return loading;
}
