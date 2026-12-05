// SPDX-License-Identifier: MIT
/// @title SwapAPP
/// @author JPeraltaDev
/// @notice Explain to an end user what this does
/// @dev Explain to a developer any extra details
pragma solidity 0.8.28;

import {IERC20} from "../lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol";

contract MockV2Router02 {
    uint256 public fixedAmountOut;

    constructor(uint256 fixedAmountOut_) {
        fixedAmountOut = fixedAmountOut_;
    }

    // Misma firma exacta que llama Swapapp vía IV2Router02
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts) {
        require(block.timestamp <= deadline, "EXPIRED");
        require(fixedAmountOut >= amountOutMin, "INSUFFICIENT_OUTPUT");

        // 1. Si Swapapp no hizo approve o no tiene tokenIn, esto revierte de verdad
        IERC20(path[0]).transferFrom(msg.sender, address(this), amountIn);

        // 2. Simula el pool enviando tokenOut directo al destinatario `to`
        IERC20(path[path.length - 1]).transfer(to, fixedAmountOut);

        // 3. Devuelve el arreglo `amounts` tal como Uniswap/SushiSwap V2
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        amounts[path.length - 1] = fixedAmountOut;
    }
}
