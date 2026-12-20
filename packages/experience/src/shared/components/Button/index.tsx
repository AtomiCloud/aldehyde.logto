import classNames from 'classnames';
import type { TFuncKey } from 'i18next';
import { type HTMLProps } from 'react';

import DynamicT from '@/shared/components/DynamicT';

import styles from './index.module.scss';
import useBusyShown from './use-busy-shown';

export type ButtonType = 'primary' | 'secondary' | 'danger';

type BaseProps = Omit<HTMLProps<HTMLButtonElement>, 'type' | 'size' | 'title'> & {
  readonly htmlType?: 'button' | 'submit' | 'reset';
  readonly type?: ButtonType;
  readonly size?: 'small' | 'large';
  readonly isDisabled?: boolean;
  readonly isLoading?: boolean;
  readonly className?: string;
  readonly onClick?: React.MouseEventHandler;
};

type Props = BaseProps & {
  readonly title: TFuncKey;
  readonly icon?: React.ReactNode;
  readonly i18nProps?: Record<string, unknown>;
};

const Button = ({
  htmlType = 'button',
  type = 'primary',
  size = 'large',
  title,
  i18nProps,
  className,
  disabled = false,
  isDisabled = false,
  isLoading = false,
  icon,
  onClick,
  ...rest
}: Props) => {
  const shown = useBusyShown(isLoading);

  return (
    <button
      {...rest}
      disabled={disabled || isDisabled || shown}
      aria-busy={shown || undefined}
      className={classNames(
        styles.button,
        styles[type],
        styles[size],
        (disabled || isDisabled) && styles.disabled,
        shown && styles.loading,
        className
      )}
      type={htmlType}
      onClick={onClick}
    >
      <span className={styles.shine} aria-hidden="true" />
      <span className={styles.content}>
        <span className={styles.idle} aria-hidden={shown || undefined}>
          {icon && <span className={styles.icon}>{icon}</span>}
          <DynamicT forKey={title} interpolation={i18nProps} />
        </span>
        <span className={styles.busy} aria-hidden={!shown}>
          <DynamicT forKey="account_center.sessions.loading" />
        </span>
      </span>
    </button>
  );
};

export default Button;
