import { Link } from '@/components/navigation/Link';
import { Button, ButtonProps } from '@mui/material';

/** A button that opens `href`, or a disabled button while there is nowhere to go yet. */
export function LinkButton({
    href,
    ...props
}: Pick<ButtonProps, 'variant' | 'startIcon' | 'sx' | 'children'> & { href?: string }) {
    return href ? (
        <Button {...props} component={Link} href={href} />
    ) : (
        <Button {...props} disabled />
    );
}
