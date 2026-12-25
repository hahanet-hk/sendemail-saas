'use client';

function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

export function Button({ variant = 'default', block = false, className = '', type = 'button', ...props }) {
  const variantClass = variant === 'outline' ? 'se-btn-outline' : variant === 'ghost' ? 'se-btn-ghost' : '';
  return <button type={type} className={cx('se-btn', variantClass, block && 'se-btn-block', className)} {...props} />;
}

export function Card({ className = '', children, ...props }) {
  return (
    <div className={cx('se-card', className)} {...props}>
      {children}
    </div>
  );
}

export function Input({ className = '', ...props }) {
  return <input className={cx('se-input', className)} {...props} />;
}

export function Select({ className = '', children, ...props }) {
  return (
    <select className={cx('se-select', className)} {...props}>
      {children}
    </select>
  );
}
