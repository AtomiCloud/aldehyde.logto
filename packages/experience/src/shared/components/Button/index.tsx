import classNames from 'classnames';
import type { TFuncKey } from 'i18next';
import { type HTMLProps } from 'react';

import DynamicT from '@/shared/components/DynamicT';

import styles from './index.module.scss';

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
  isDisabled = false,
  isLoading = false,
  icon,
  onClick,
  ...rest
}: Props) => {
  return (
    <button
      disabled={isDisabled || isLoading}
      aria-busy={isLoading || undefined}
      className={classNames(
        styles.button,
        styles[type],
        styles[size],
        isDisabled && styles.disabled,
        isLoading && styles.loading,
        className
      )}
      type={htmlType}
      onClick={onClick}
      {...rest}
    >
      <span className={styles.shine} aria-hidden="true" />
      <span className={styles.content}>
        <span className={styles.idle} aria-hidden={isLoading || undefined}>
          {icon && <span className={styles.icon}>{icon}</span>}
          <DynamicT forKey={title} interpolation={i18nProps} />
        </span>
        <span className={styles.busy} aria-hidden={!isLoading}>
          <DynamicT forKey="account_center.sessions.loading" />
        </span>
      </span>
    </button>
  );
};

export default Button;
