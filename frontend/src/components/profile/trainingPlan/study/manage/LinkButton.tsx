import { Link } from '@/components/navigation/Link';
import { Button, ButtonProps } from '@mui/material';
import { MouseEvent } from 'react';

/**
 * A button that opens `href`, or a disabled button while there is nowhere to go yet. A plain
 * click goes through `onFollow` instead, so the page can save first. A click that opens another
 * tab leaves this page as it is.
 */
export function LinkButton({
    href,
    onFollow,
    ...props
}: Pick<ButtonProps, 'variant' | 'startIcon' | 'sx' | 'children' | 'aria-label'> & {
    href?: string;
    onFollow: (href: string) => void;
}) {
    if (!href) return <Button {...props} disabled />;
    const follow = (event: MouseEvent) => {
        if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return;
        }
        event.preventDefault();
        onFollow(href);
    };
    return <Button {...props} component={Link} href={href} onClick={follow} />;
}
